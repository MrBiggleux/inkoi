import { AUTO_COLOR } from '@/features/ink/drawingSvg';
import { drawStroke, outlineToSvgPath, paintOrder, strokeOutline } from '@/features/ink/strokes';
import type { InkPoint, InkStroke } from '@/lib/types';
import type { ReferenceBoard } from './referenceBoard';
import {
  addStroke,
  boxesIn,
  fitRect,
  indexBoard,
  intersects,
  levelFor,
  regionsIn,
  strokeRect,
  strokesIn,
  TILE,
  tilesFor,
  tileWorld,
  viewRect,
  zoomAt,
  type BoardIndex,
  type Rect,
  type View,
} from './spatial';

/*
 * Moteur du canevas maison, prototype W1.0 (ADR 0023 § 2 et § 6, #618). Impératif, hors de
 * React : le composant `CanvasBoard` lui donne ses éléments et ne se redessine que lorsque les
 * objets à l'écran changent. Trois couches :
 *
 * 1. l'encre terminée, peinte par tuiles de 256 px à des paliers de zoom en puissances de deux,
 *    gardées en mémoire et recomposées sur un seul canevas à chaque image ; une tuile manquante
 *    se peint dans un budget de temps par image, la tuile d'un autre palier tient sa place en
 *    attendant ;
 * 2. les objets, des éléments HTML montés seulement quand leur région est à l'écran ; de loin
 *    (zoom ≤ 25 %), ils sont peints dans les tuiles, en aplats ;
 * 3. le tracé en cours, seul redessiné pendant l'écriture, sur un canevas à part, comme dans
 *    les carnets (même code : `drawStroke` ; la latence se mesure par `inkLatency.ts`).
 *
 * Rien n'est enregistré : un tracé écrit reste en mémoire le temps de la page.
 */

/** Zoom permis : 2 % à 800 % (l'ADR propose 5 % ; voir § 2, résultat du prototype). */
export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 8;
/** Jusqu'à ce palier (25 %), les objets sont peints dans les tuiles ; au-dessus, montés en HTML. */
const OBJECT_LEVEL = -2;
/** Temps de peinture des tuiles manquantes, par image. */
const BUDGET_MS = 8;
/** Mémoire des tuiles gardées (octets), celles à l'écran exceptées. */
const TILE_MEMORY = 96 * 1024 * 1024;
/** En dessous de cette épaisseur à l'écran, un tracé est une simple ligne (sans perfect-freehand). */
const THIN = 1.5;

export interface CanvasStats {
  strokes: number;
  tiles: number;
  tileBytes: number;
  strokePaths: number;
  view: View;
}

export interface CanvasElements {
  root: HTMLElement;
  composite: HTMLCanvasElement;
  live: HTMLCanvasElement;
  layer: HTMLElement;
}

export interface CanvasHooks {
  /** Boîtes à monter en HTML (indices dans `board.boxes`), quand la liste change. */
  onVisible: (boxes: number[]) => void;
  /** Image qui suit la première composition. */
  onFirstFrame?: () => void;
}

interface Tile {
  canvas: HTMLCanvasElement;
  level: number;
  used: number;
}

interface Colors {
  ink: string;
  muted: string;
  border: string;
  hues: Record<string, string>;
}

const HUE_NAMES = ['gray', 'yellow', 'green', 'blue', 'pink', 'orange', 'purple'];

/** Couleurs du thème lues sur l'élément (le 2D ne connaît pas les variables CSS). */
function readColors(element: HTMLElement): Colors {
  const style = getComputedStyle(element);
  const token = (name: string) => style.getPropertyValue(name).trim();
  // Contraste élevé : les teintes s'effacent, comme dans les diagrammes.
  const plain = document.documentElement.dataset.palette?.startsWith('contraste');
  return {
    ink: style.color,
    muted: token('--text-muted'),
    border: token('--border-strong'),
    hues: Object.fromEntries(
      HUE_NAMES.map((h) => [h, plain ? token('--text-muted') : token(`--hue-${h}`)]),
    ),
  };
}

/** La vue, observable : l'affichage du zoom la suit sans redessiner le canevas par React. */
export class ViewStore {
  private listeners = new Set<() => void>();
  constructor(private view: View) {}
  get = () => this.view;
  set(next: View) {
    this.view = next;
    this.listeners.forEach((listener) => listener());
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
}

type Gesture =
  | { kind: 'pan'; pointerId: number; x: number; y: number }
  | { kind: 'stroke'; pointerId: number; stroke: InkStroke };

export class CanvasEngine {
  private board: ReferenceBoard;
  private index: BoardIndex;
  private width = 0;
  private height = 0;
  private ratio = 1;
  private tiles = new Map<string, Tile>();
  private tileBytes = 0;
  private paths: (Path2D | undefined)[] = [];
  private colors: Colors;
  private frame = 0;
  private clock = 0;
  private first = true;
  private visibleKey: string | null = null;
  private clearLive = false;
  private idle: (() => void)[] = [];
  private gesture: Gesture | null = null;
  private connectors: { x0: number; y0: number; x1: number; y1: number; rect: Rect }[];
  private sizes: ResizeObserver;
  private theme: MutationObserver;
  /** Barre d'espace tenue : le glisser déplace la vue, quel que soit l'outil. */
  space = false;

  constructor(
    source: ReferenceBoard,
    readonly store: ViewStore,
    private els: CanvasElements,
    private hooks: CanvasHooks,
  ) {
    // Copie des tracés : un tracé écrit ici ne rejoint pas le tableau des autres moteurs.
    this.board = { ...source, strokes: [...source.strokes] };
    this.index = indexBoard(this.board);
    const byId = new Map(this.board.boxes.map((b) => [b.id, b]));
    this.connectors = this.board.connectors.flatMap((c) => {
      const a = byId.get(c.from);
      const b = byId.get(c.to);
      if (!a || !b) return [];
      const x0 = a.x + a.width / 2;
      const y0 = a.y + a.height / 2;
      const x1 = b.x + b.width / 2;
      const y1 = b.y + b.height / 2;
      const rect = {
        x0: Math.min(x0, x1),
        y0: Math.min(y0, y1),
        x1: Math.max(x0, x1),
        y1: Math.max(y0, y1),
      };
      return [{ x0, y0, x1, y1, rect }];
    });
    this.colors = readColors(els.root);
    this.sizes = new ResizeObserver(() => this.resize());
    this.sizes.observe(els.root);
    // Thème changé : couleurs relues, tuiles repeintes.
    this.theme = new MutationObserver(() => {
      this.colors = readColors(els.root);
      this.dropTiles(() => true);
      this.schedule();
    });
    this.theme.observe(document.documentElement, { attributes: true });
    this.resize();
  }

  destroy() {
    this.sizes.disconnect();
    this.theme.disconnect();
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  get boxes() {
    return this.board.boxes;
  }

  private resize() {
    this.ratio = window.devicePixelRatio || 1;
    this.width = this.els.root.clientWidth;
    this.height = this.els.root.clientHeight;
    for (const canvas of [this.els.composite, this.els.live]) {
      canvas.width = Math.round(this.width * this.ratio);
      canvas.height = Math.round(this.height * this.ratio);
    }
    this.schedule();
  }

  private schedule() {
    if (!this.frame) this.frame = requestAnimationFrame(() => this.render());
  }

  setView(next: View) {
    this.store.set(next);
    this.schedule();
  }

  /* ------------------------------------------------------------------- Tuiles */

  /** Chemin d'un tracé, calculé une fois (perfect-freehand coûte cher). */
  private pathOf(i: number) {
    let path = this.paths[i];
    if (!path)
      this.paths[i] = path = new Path2D(outlineToSvgPath(strokeOutline(this.board.strokes[i])));
    return path;
  }

  private colorOf(stroke: InkStroke) {
    return stroke.color === AUTO_COLOR ? this.colors.ink : stroke.color;
  }

  /** Peint une tuile : objets en aplats de loin, puis l'encre, surligneur dessous. */
  private paintTile(level: number, tx: number, ty: number) {
    const size = tileWorld(level);
    const scale = 2 ** level;
    const pixels = Math.round(TILE * this.ratio);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = pixels;
    const ctx = canvas.getContext('2d')!;
    const k = this.ratio * scale;
    ctx.setTransform(k, 0, 0, k, -tx * TILE * this.ratio, -ty * TILE * this.ratio);
    const rect: Rect = { x0: tx * size, y0: ty * size, x1: (tx + 1) * size, y1: (ty + 1) * size };
    const colors = this.colors;
    if (level <= OBJECT_LEVEL)
      for (const i of boxesIn(this.index, this.board, rect)) {
        const box = this.board.boxes[i];
        if (box.kind === 'frame') {
          ctx.strokeStyle = colors.border;
          ctx.lineWidth = 1 / scale;
          ctx.strokeRect(box.x, box.y, box.width, box.height);
          continue;
        }
        ctx.fillStyle = box.kind === 'text' ? colors.muted : colors.hues[box.hue ?? 'gray'];
        ctx.globalAlpha = box.kind === 'note' || box.kind === 'shape' ? 0.45 : 0.25;
        if (box.kind === 'text')
          ctx.fillRect(box.x, box.y + box.height / 3, box.width, box.height / 3);
        else ctx.fillRect(box.x, box.y, box.width, box.height);
        ctx.globalAlpha = 1;
      }
    const strokes = paintOrder(
      strokesIn(this.index, rect).map((i) => ({ i, tool: this.board.strokes[i].tool })),
    );
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // De loin, les tracés trop fins pour perfect-freehand sont des lignes, groupées par encre :
    // un seul chemin par couleur (l'ordre entre deux encres ne se voit plus à cette taille).
    const thin = new Map<string, number[]>();
    for (const { i } of strokes) {
      const stroke = this.board.strokes[i];
      if (stroke.size * scale < THIN) {
        const key = `${stroke.tool}|${stroke.color}`;
        const group = thin.get(key);
        if (group) group.push(i);
        else thin.set(key, [i]);
        continue;
      }
      ctx.globalAlpha = stroke.tool === 'highlighter' ? 0.35 : 1;
      ctx.fillStyle = this.colorOf(stroke);
      ctx.fill(this.pathOf(i));
    }
    for (const group of thin.values()) {
      const first = this.board.strokes[group[0]];
      ctx.globalAlpha = first.tool === 'highlighter' ? 0.35 : 1;
      ctx.strokeStyle = this.colorOf(first);
      ctx.lineWidth = Math.max(first.size, 0.75 / scale);
      // Un point n'est gardé qu'à un pixel au moins du précédent : de loin, un mot tient en
      // quelques pixels et ses trente points n'ajoutent rien à l'image.
      const step = 1 / scale;
      ctx.beginPath();
      for (const i of group) {
        const points = this.board.strokes[i].points;
        let last = points[0];
        ctx.moveTo(last.x, last.y);
        for (let n = 1; n < points.length; n++) {
          const p = points[n];
          if (n < points.length - 1 && Math.abs(p.x - last.x) + Math.abs(p.y - last.y) < step)
            continue;
          ctx.lineTo(p.x, p.y);
          last = p;
        }
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    this.tiles.set(`${level}:${tx}:${ty}`, { canvas, level, used: this.clock });
    this.tileBytes += pixels * pixels * 4;
  }

  private dropTiles(match: (tile: Tile, tx: number, ty: number) => boolean) {
    for (const [key, tile] of this.tiles) {
      const [, tx, ty] = key.split(':').map(Number);
      if (!match(tile, tx, ty)) continue;
      this.tiles.delete(key);
      this.tileBytes -= tile.canvas.width * tile.canvas.height * 4;
    }
  }

  /** Oublie les tuiles les plus anciennes au-delà de la mémoire permise. */
  private evict(keep: Set<string>) {
    if (this.tileBytes <= TILE_MEMORY) return;
    const old = [...this.tiles]
      .filter(([key]) => !keep.has(key))
      .sort((a, b) => a[1].used - b[1].used);
    for (const [key, tile] of old) {
      if (this.tileBytes <= TILE_MEMORY) break;
      this.tiles.delete(key);
      this.tileBytes -= tile.canvas.width * tile.canvas.height * 4;
    }
  }

  /** Tuile d'un autre palier qui tient la place d'une tuile pas encore peinte. */
  private standIn(
    ctx: CanvasRenderingContext2D,
    level: number,
    tx: number,
    ty: number,
    dx: number,
    dy: number,
    dw: number,
  ) {
    for (let up = 1; up <= 4; up++) {
      const f = 2 ** up;
      const parent = this.tiles.get(`${level - up}:${Math.floor(tx / f)}:${Math.floor(ty / f)}`);
      if (!parent) continue;
      const part = parent.canvas.width / f;
      const sx = (((tx % f) + f) % f) * part;
      const sy = (((ty % f) + f) % f) * part;
      ctx.drawImage(parent.canvas, sx, sy, part, part, dx, dy, dw, dw);
      return;
    }
    for (let cy = 0; cy < 2; cy++)
      for (let cx = 0; cx < 2; cx++) {
        const child = this.tiles.get(`${level + 1}:${tx * 2 + cx}:${ty * 2 + cy}`);
        if (child)
          ctx.drawImage(child.canvas, dx + (cx * dw) / 2, dy + (cy * dw) / 2, dw / 2, dw / 2);
      }
  }

  /* -------------------------------------------------------------------- Image */

  private render() {
    this.frame = 0;
    this.clock++;
    if (!this.width) return;
    const view = this.store.get();
    const level = levelFor(view.zoom);
    const rect = viewRect(view, this.width, this.height);
    const needed = tilesFor(rect, level);
    const size = tileWorld(level);
    const start = performance.now();
    let missing = 0;
    const keep = new Set<string>();
    for (const { tx, ty } of needed) {
      const key = `${level}:${tx}:${ty}`;
      keep.add(key);
      const tile = this.tiles.get(key);
      if (tile) tile.used = this.clock;
      // Après un tracé, ses tuiles se repeignent tout de suite, sans attendre le budget.
      else if (this.clearLive || performance.now() - start < BUDGET_MS)
        this.paintTile(level, tx, ty);
      else missing++;
    }
    const ctx = this.els.composite.getContext('2d')!;
    const r = this.ratio;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.els.composite.width, this.els.composite.height);
    const screen = size * view.zoom * r;
    for (const { tx, ty } of needed) {
      const dx = (tx * size * view.zoom + view.tx) * r;
      const dy = (ty * size * view.zoom + view.ty) * r;
      const tile = this.tiles.get(`${level}:${tx}:${ty}`);
      if (tile) ctx.drawImage(tile.canvas, dx, dy, screen, screen);
      else this.standIn(ctx, level, tx, ty, dx, dy, screen);
    }
    // Connecteurs : traits droits d'un centre à l'autre (simplifiés), avec l'encre.
    ctx.setTransform(r * view.zoom, 0, 0, r * view.zoom, r * view.tx, r * view.ty);
    ctx.strokeStyle = this.colors.muted;
    ctx.lineWidth = Math.max(1.5, 0.75 / view.zoom);
    ctx.beginPath();
    for (const c of this.connectors) {
      if (!intersects(c.rect, rect)) continue;
      ctx.moveTo(c.x0, c.y0);
      ctx.lineTo(c.x1, c.y1);
    }
    ctx.stroke();
    this.evict(keep);

    // Objets : la couche suit la vue ; ses éléments ne changent que si les régions changent.
    this.els.layer.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.zoom})`;
    const margin = (rect.x1 - rect.x0) * 0.25;
    const around = {
      x0: rect.x0 - margin,
      y0: rect.y0 - margin,
      x1: rect.x1 + margin,
      y1: rect.y1 + margin,
    };
    const near = level > OBJECT_LEVEL ? regionsIn(this.index, around) : [];
    const key = level > OBJECT_LEVEL ? near.map((g) => `${g.rx},${g.ry}`).join(';') : '';
    if (key !== this.visibleKey) {
      this.visibleKey = key;
      this.hooks.onVisible(level > OBJECT_LEVEL ? boxesIn(this.index, this.board, around) : []);
    }

    if (this.clearLive) {
      this.clearLive = false;
      this.liveContext();
    }
    if (this.first) {
      this.first = false;
      requestAnimationFrame(() => this.hooks.onFirstFrame?.());
    }
    if (missing) this.schedule();
    else if (this.idle.length) {
      const waiting = this.idle;
      this.idle = [];
      requestAnimationFrame(() => waiting.forEach((resolve) => resolve()));
    }
  }

  /** Se résout à l'image qui suit celle où toutes les tuiles à l'écran sont peintes. */
  painted() {
    return new Promise<void>((resolve) => {
      this.idle.push(resolve);
      this.schedule();
    });
  }

  stats(): CanvasStats {
    return {
      strokes: this.board.strokes.length,
      tiles: this.tiles.size,
      tileBytes: this.tileBytes,
      strokePaths: this.paths.filter(Boolean).length,
      view: this.store.get(),
    };
  }

  /* -------------------------------------------------------------------- Vue */

  /** Zoom sous le pointeur (coordonnées de l'élément), borné. */
  zoomAround(factor: number, px = this.width / 2, py = this.height / 2) {
    const view = this.store.get();
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor));
    this.setView(zoomAt(view, px, py, next));
  }

  panBy(dx: number, dy: number) {
    const view = this.store.get();
    this.setView({ ...view, tx: view.tx + dx, ty: view.ty + dy });
  }

  /** « Tout afficher » : bornes des régions et des cadres, sans lire les objets. */
  fit() {
    const bounds = this.index.bounds;
    if (bounds) this.setView(fitRect(bounds, this.width, this.height, MIN_ZOOM, MAX_ZOOM));
  }

  /**
   * Molette : défilement (Maj : horizontal) ; Ctrl ou ⌘ (et pincement du pavé) : zoom sous le
   * pointeur, au pas de d3-zoom (React Flow, pincement ×10 sous macOS) : le même geste donne le
   * même zoom qu'au mode `board`.
   */
  wheel(event: WheelEvent) {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002;
    if (event.ctrlKey || event.metaKey) {
      const pinch = event.ctrlKey && navigator.userAgent.includes('Mac') ? 10 : 1;
      const box = this.els.root.getBoundingClientRect();
      this.zoomAround(
        2 ** (-event.deltaY * unit * pinch),
        event.clientX - box.left,
        event.clientY - box.top,
      );
    } else if (event.shiftKey) this.panBy(-event.deltaY, 0);
    else this.panBy(-event.deltaX, -event.deltaY);
  }

  /* ------------------------------------------------------------ Encre en cours */

  private liveContext() {
    const canvas = this.els.live;
    const ctx = canvas.getContext('2d')!;
    const { tx, ty, zoom } = this.store.get();
    const r = this.ratio;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(r * zoom, 0, 0, r * zoom, r * tx, r * ty);
    return ctx;
  }

  private drawLive(stroke: InkStroke) {
    const color = stroke.color === AUTO_COLOR ? this.colors.ink : stroke.color;
    drawStroke(this.liveContext(), { ...stroke, color }, false);
  }

  private toPoint(event: PointerEvent): InkPoint {
    const rect = this.els.live.getBoundingClientRect();
    const { tx, ty, zoom } = this.store.get();
    return {
      x: (event.clientX - rect.left - tx) / zoom,
      y: (event.clientY - rect.top - ty) / zoom,
      p: event.pointerType === 'pen' ? event.pressure || 0.5 : 0.5,
    };
  }

  pointerDown(event: PointerEvent, pen: boolean) {
    if (event.button !== 0 && event.button !== 1) return;
    event.preventDefault();
    this.els.live.setPointerCapture(event.pointerId);
    if (!pen || this.space || event.button === 1) {
      this.gesture = {
        kind: 'pan',
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
      };
      return;
    }
    const stroke: InkStroke = {
      id: `w${this.board.strokes.length}`,
      tool: 'pen',
      color: AUTO_COLOR,
      // Épaisseur choisie à l'écran, comme au tableau blanc des diagrammes.
      size: 3 / this.store.get().zoom,
      points: [this.toPoint(event)],
    };
    this.gesture = { kind: 'stroke', pointerId: event.pointerId, stroke };
    this.drawLive(stroke);
  }

  /** Vrai si un point du tracé a été dessiné (à horodater pour la latence). */
  pointerMove(event: PointerEvent): boolean {
    const g = this.gesture;
    if (!g || g.pointerId !== event.pointerId) return false;
    if (g.kind === 'pan') {
      this.panBy(event.clientX - g.x, event.clientY - g.y);
      g.x = event.clientX;
      g.y = event.clientY;
      return false;
    }
    const events = event.getCoalescedEvents?.() ?? [event];
    const list = g.stroke.points;
    const zoom = this.store.get().zoom;
    for (const p of (events.length ? events : [event]).map((e) => this.toPoint(e))) {
      const end = list[list.length - 1];
      if (Math.hypot(p.x - end.x, p.y - end.y) >= 0.5 / zoom) list.push(p);
    }
    // Seul le tracé en cours est redessiné.
    this.drawLive(g.stroke);
    return true;
  }

  pointerUp(event: PointerEvent) {
    const g = this.gesture;
    if (!g || g.pointerId !== event.pointerId) return;
    this.gesture = null;
    if (g.kind !== 'stroke') return;
    const stroke = { ...g.stroke, points: [...g.stroke.points] };
    this.index = addStroke(this.index, this.board, stroke);
    // Tuiles touchées, à tous les paliers gardés : repeintes à la prochaine image.
    const r = strokeRect(stroke);
    this.dropTiles((tile, tx, ty) => {
      const size = tileWorld(tile.level);
      return intersects(r, {
        x0: tx * size,
        y0: ty * size,
        x1: (tx + 1) * size,
        y1: (ty + 1) * size,
      });
    });
    // Le tracé reste sur le canevas du dessus jusqu'à ce que sa tuile soit repeinte.
    this.clearLive = true;
    this.schedule();
  }
}
