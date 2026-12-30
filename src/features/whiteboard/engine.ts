import { TONES, type Tone } from '@/features/decor/model';
import { TONE_VAR } from '@/features/decor/motifs';
import { AUTO_COLOR } from '@/features/ink/drawingSvg';
import { eraseArea, type EraserMode } from '@/features/ink/eraser';
import { strokesInLasso, type Point, type Transform } from '@/features/ink/lasso';
import { recognizeShape, straighten } from '@/features/ink/shapes';
import {
  drawStroke,
  outlineToSvgPath,
  paintOrder,
  strokeHit,
  strokeOutline,
} from '@/features/ink/strokes';
import type { InkPoint, InkStroke, InkTool } from '@/lib/types';
import {
  clampToPlane,
  clampView,
  clampZoom,
  fitRect,
  grown,
  insidePlane,
  intersects,
  levelFor,
  regionsToRead,
  TILE,
  tileKey,
  tileRect,
  tilesFor,
  tileWorld,
  union,
  viewRect,
  zoomAt,
  type Rect,
  type View,
} from './geometry';
import { connectorAt, connectorsInLoop } from './connectors';
import {
  boardStroke,
  byStack,
  connectorBox,
  reachBox,
  type BoardConnector,
  type BoardObject,
  type BoardStroke,
} from './model';
import { objectAt, objectsInLoop, type Placeable } from './objects';
import type { BoardSession, StrokePatch } from './session';
import {
  TileCache,
  tileBudget,
  tileBytes,
  tileRatio,
  worstViewTiles,
  type TilePlatform,
} from './tiles';

/*
 * Moteur du canevas du tableau blanc (ADR 0023 § 6), impératif, hors de React : la vue
 * `WhiteboardView` lui donne ses éléments et ne se redessine que lorsque les objets à l'écran
 * changent, jamais à chaque image d'un déplacement ou d'un zoom. Repris du prototype W1.0
 * (`prototype/canvasEngine.ts`), branché sur le tableau lu par régions (`session.ts`).
 *
 * 1. L'encre terminée : tuiles de 256 px à des paliers de zoom en puissances de deux, gardées
 *    dans une mémoire bornée (`tiles.ts`), recomposées sur un seul canevas à chaque image. Une
 *    tuile manquante ou périmée se peint dans un budget de temps par image ; en attendant, la
 *    tuile d'avant ou celle d'un autre palier tient sa place.
 * 2. Les objets : des éléments HTML montés seulement près de l'écran (`onVisible`). De loin
 *    (zoom ≤ 25 %), ils sont peints dans les tuiles, en aplats : c'est l'image réduite du § 6.
 * 3. Le tracé en cours, seul redessiné pendant l'écriture, sur un canevas à part, par le code des
 *    carnets (`drawStroke`).
 *
 * Gestes : le stylet dessine ; le doigt déplace la vue quand « stylet seulement » est actif ; un
 * second contact abandonne le tracé et pince (zoom) ; barre d'espace, bouton du milieu ou outil
 * Main : déplacement. Rien ne s'écrit pendant un geste : `session.commit` à sa fin.
 *
 * Objets (lot W1.3) : le canevas de l'encre est au-dessus d'eux, c'est donc lui qui reçoit le
 * pointeur. L'outil Sélection et le lasso cherchent ce qui est dessous par le calcul (`pick`),
 * tracés d'abord puisqu'ils sont dessinés au-dessus ; la gomme ne prend que de l'encre. Les
 * outils post-it, forme et texte tirent un rectangle (ou un simple clic) que la vue remplit.
 *
 * Connecteurs (lot W1.4) : l'outil Connecteur part d'un objet et va vers un autre (`onLink`) ; la
 * vue dessine le lien en cours et le crée. Un connecteur se prend par son tracé : de près avant
 * l'objet qu'il traverse, de plus loin seulement là où il n'y a pas d'objet (`pick`). De loin, il
 * est un trait entre ses deux derniers points connus, en pointillés si un bout a disparu.
 */

export type BoardTool =
  | 'select'
  | 'hand'
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'lasso'
  | 'note'
  | 'shape'
  | 'text'
  | 'connector';

/** Geste de l'outil Connecteur : parti de l'objet `from`, le pointeur est en `point`. */
export interface LinkGesture {
  phase: 'move' | 'end' | 'cancel';
  from: string;
  point: Point;
  /** Objet sous le pointeur ; `null` : le vide. */
  over: string | null;
  /** Le pointeur a assez bougé pour que ce soit un glisser, pas un toucher. */
  moved: boolean;
}

/** Outils qui posent un objet. */
const PLACING: Partial<Record<BoardTool, true>> = { note: true, shape: true, text: true };

export interface ToolState {
  tool: BoardTool;
  /** Encre du stylo (`AUTO_COLOR` : celle du texte du thème). */
  ink: string;
  highlight: string;
  /** Épaisseur choisie, en pixels à l'écran. */
  size: number;
  eraser: EraserMode;
  /** Formes reconnues après un maintien. */
  shapes: boolean;
  /** Le doigt déplace la vue, seul le stylet dessine. */
  penOnly: boolean;
  /** Tableau en lecture seule (il attend son journal) : la vue bouge, rien ne se dessine. */
  locked: boolean;
  /** Ce que pose l'outil Forme : une forme de la bibliothèque, ou un cadre. */
  frame: boolean;
}

export interface EngineElements {
  root: HTMLElement;
  composite: HTMLCanvasElement;
  live: HTMLCanvasElement;
  /** Couche des objets : transformée à chaque image (déplacement et zoom). */
  layer: HTMLElement;
  /** Couche de la sélection : déplacée à chaque image, sans zoom (ses poignées gardent leur taille). */
  overlay: HTMLElement;
  /** Motif du fond (points, quadrillage, lignes) : son pas et sa place suivent la vue. */
  pattern: HTMLElement;
}

export interface Visible {
  objects: BoardObject[];
  connectors: BoardConnector[];
}

export interface EngineHooks {
  /** Objets à monter en HTML, quand la liste change ; vide de loin. */
  onVisible: (visible: Visible) => void;
  onSelect: (ids: string[]) => void;
  /** Premier stylet vu : la vue active « stylet seulement ». */
  onPen?: () => void;
  /** Un point du tracé en cours vient d'être dessiné (latence, `inkLatency.ts`). */
  onStrokeTime?: (timeStamp: number) => void;
  onFirstFrame?: () => void;
  /** Un tracé vient d'être écrit (l'état vide disparaît, la vue reprend le focus). */
  onDrawn?: () => void;
  /** Outil post-it, forme ou texte : le rectangle tiré, ou le point d'un simple clic. */
  onPlace?: (kind: Placeable, at: Rect | Point) => void;
  /**
   * Outil Sélection : ce qui vient d'être pris sous le pointeur est tiré. `done` : au
   * relâchement. Pendant le geste, la vue le montre sans rien écrire.
   */
  onDrag?: (dx: number, dy: number, done: boolean) => void;
  /** Outil Sélection : toucher, sans déplacement, de ce qui était déjà choisi seul. */
  onTap?: (id: string) => void;
  /** Outil Connecteur : le lien en cours, puis sa fin ou son abandon. */
  onLink?: (gesture: LinkGesture) => void;
}

export interface EngineStats {
  tiles: number;
  tileBytes: number;
  tileBudget: number;
  evicted: number;
  regions: number;
  view: View;
}

/** Jusqu'à ce palier (25 %), les objets sont peints dans les tuiles ; au-dessus, montés en HTML. */
export const FAR_LEVEL = -2;
/** Temps de peinture des tuiles manquantes, par image. */
const BUDGET_MS = 8;
/** En dessous de cette épaisseur à l'écran, un tracé est une simple ligne (sans perfect-freehand). */
const THIN = 1.5;
/** Rayon de la gomme, en pixels à l'écran. */
const ERASER_RADIUS = 10;
/** Bouton « gomme » à l'arrière de nombreux stylets. */
const PEN_ERASER_BUTTON = 32;
/** Maintien immobile qui transforme le tracé en forme nette, et bougé toléré (pixels). */
const HOLD_MS = 550;
const HOLD_TOLERANCE = 4;
/** Geste plus petit que ça (pixels) : un toucher, qui prend le tracé dessous. */
const TAP = 6;
/** Prise d'un connecteur, en pixels de part et d'autre de son tracé : précise, puis au doigt. */
const LINE_REACH = 6;
const LINE_REACH_COARSE = 22;
/** Marge du toucher autour d'un objet, en unités du plan : le titre d'un cadre, au-dessus de lui. */
const TITLE_REACH = 48;
/** Sans changement de zoom pendant ce temps (ms), le geste est fini : les ombres reviennent. */
const ZOOM_REST = 200;
/** Pas du motif du fond, en unités du plan. */
const PATTERN_STEP = 32;

const HUES = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];

interface Colors {
  ink: string;
  muted: string;
  border: string;
  accent: string;
  hues: Record<string, string>;
  /** Teintes des décorations. */
  tones: Record<Tone, string>;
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
  | {
      kind: 'stroke';
      pointerId: number;
      pointerType: string;
      stroke: InkStroke;
      hold?: { anchor: Point; timer: ReturnType<typeof setTimeout> };
      shaped?: boolean;
    }
  | { kind: 'erase'; pointerId: number; pointerType: string; last: InkPoint }
  | {
      kind: 'loop';
      pointerId: number;
      pointerType: string;
      shape: 'lasso' | 'box';
      points: Point[];
    }
  | {
      kind: 'place';
      pointerId: number;
      pointerType: string;
      what: Placeable;
      from: Point;
      to: Point;
    }
  | {
      kind: 'drag';
      pointerId: number;
      pointerType: string;
      from: Point;
      /** Le pointeur a assez bougé : c'est un déplacement, plus un simple toucher. */
      moved: boolean;
      /** Ce qui est pris, s'il était déjà choisi seul avant ce geste (un toucher l'ouvre). */
      again: string | null;
    }
  | {
      kind: 'link';
      pointerId: number;
      pointerType: string;
      from: string;
      start: Point;
      point: Point;
      moved: boolean;
    }
  | { kind: 'pinch'; distance: number; zoom: number; x: number; y: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

export class CanvasEngine {
  private width = 0;
  private height = 0;
  /** Densité de l'écran (canevas composé) et densité des tuiles (plafonnée). */
  private ratio = 1;
  /** Fin de l'écoute de la densité de l'écran. */
  private density: (() => void) | undefined;
  private tilePixels = 1;
  private tiles: TileCache<HTMLCanvasElement>;
  private paths = new WeakMap<BoardStroke, Path2D>();
  private colors: Colors;
  /** Zoom du dernier placement (0 : aucun), et fin attendue du geste de zoom. */
  private placedZoom = 0;
  private zoomRest: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private clock = 0;
  private first = true;
  private visibleKey: string | null = null;
  private clearLive = false;
  private urgent = false;
  private idle: (() => void)[] = [];
  private gesture: Gesture | null = null;
  private touches = new Map<number, { x: number; y: number }>();
  /** Gomme et sélection en cours : tracés cachés des tuiles, et tracés montrés à leur place. */
  private hidden = new Set<string>();
  private extra = new Map<string, BoardStroke>();
  private preview: { ids: ReadonlySet<string>; strokes: BoardStroke[] } | null = null;
  private transform: Transform | null = null;
  private sizes: ResizeObserver;
  private theme: MutationObserver;
  private unsubscribe: () => void;
  private tween = 0;
  private destroyed = false;
  /** Barre d'espace tenue : le glisser déplace la vue, quel que soit l'outil. */
  private space = false;
  /** Dernier déplacement d'un geste de l'outil Sélection : celui qui s'écrit au relâchement. */
  private lastDrag: Point | null = null;
  private tools: ToolState = {
    tool: 'pen',
    ink: AUTO_COLOR,
    highlight: '',
    size: 3,
    eraser: 'stroke',
    shapes: true,
    penOnly: false,
    locked: false,
    frame: false,
  };

  constructor(
    readonly session: BoardSession,
    readonly store: ViewStore,
    private els: EngineElements,
    private hooks: EngineHooks,
    private platform: Omit<TilePlatform, 'ratio'> = { coarse: false },
  ) {
    this.tiles = new TileCache(tileBudget({ ...platform, ratio: 1 }));
    this.colors = this.readColors();
    this.sizes = new ResizeObserver(() => this.resize());
    this.sizes.observe(els.root);
    // Thème ou apparence de la page changés : couleurs relues, tuiles repeintes.
    this.theme = new MutationObserver(() => this.recolor());
    this.theme.observe(document.documentElement, { attributes: true });
    const look = els.root.closest('.page-look');
    if (look) this.theme.observe(look, { attributes: true });
    this.resize();
    this.watchDensity();
    // Objet créé, déplacé ou retiré : la liste montée suit dans le même rendu que le geste, sans
    // attendre l'image suivante (un objet déplacé ne repasse pas par son ancienne place).
    this.unsubscribe = session.subscribe(() => this.syncVisible());
  }

  /**
   * Densité de l'écran changée sans que la taille du canevas change (fenêtre passée d'un écran
   * ordinaire à un écran dense, zoom du navigateur) : `ResizeObserver` ne le voit pas. La requête
   * vise la densité du moment, et se repose à chaque changement.
   */
  private watchDensity() {
    this.density?.();
    this.density = undefined;
    if (this.destroyed || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    if (typeof query.addEventListener !== 'function') return;
    const changed = () => {
      this.resize();
      this.watchDensity();
    };
    query.addEventListener('change', changed);
    this.density = () => query.removeEventListener('change', changed);
  }

  /** Réglages des outils, recopiés par la vue après chaque rendu et lus au moment du geste. */
  setTools(tools: ToolState) {
    this.tools = tools;
  }

  /** Barre d'espace tenue ou relâchée. */
  holdSpace(held: boolean) {
    this.space = held;
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.zoomRest);
    this.els.layer.classList.remove('zooming');
    this.stopHold();
    this.sizes.disconnect();
    this.theme.disconnect();
    this.unsubscribe();
    this.density?.();
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.tween);
    this.frame = 0;
  }

  /** Couleurs du thème lues sur l'élément : le canevas 2D ne connaît pas les variables CSS. */
  private readColors(): Colors {
    const style = getComputedStyle(this.els.root);
    const token = (name: string) => style.getPropertyValue(name).trim();
    // Contraste élevé : les teintes s'effacent, comme dans les diagrammes.
    const root = document.documentElement.dataset;
    const plain = root.palette?.startsWith('contraste') || root.forced === 'on';
    return {
      ink: style.color,
      muted: token('--text-muted'),
      border: token('--border-strong'),
      accent: token('--accent'),
      hues: Object.fromEntries(
        HUES.map((h) => [h, plain ? token('--text-muted') : token(`--hue-${h}`)]),
      ),
      tones: Object.fromEntries(
        // `var(--ok)` → la valeur de `--ok`.
        TONES.map((tone) => [tone, token(TONE_VAR[tone].slice(4, -1))]),
      ) as Record<Tone, string>,
    };
  }

  private recolor() {
    const next = this.readColors();
    if (JSON.stringify(next) === JSON.stringify(this.colors)) return;
    this.colors = next;
    this.tiles.invalidate();
    this.schedule();
  }

  private resize() {
    const ratio = window.devicePixelRatio || 1;
    const tile = tileRatio(ratio);
    if (Math.round(TILE * tile) !== this.tilePixels) this.tiles.clear();
    this.ratio = ratio;
    this.tilePixels = Math.round(TILE * tile);
    this.width = this.els.root.clientWidth;
    this.height = this.els.root.clientHeight;
    this.tiles.budget = tileBudget(
      { ...this.platform, ratio: tile },
      worstViewTiles(this.width, this.height),
    );
    for (const canvas of [this.els.composite, this.els.live]) {
      canvas.width = Math.round(this.width * ratio);
      canvas.height = Math.round(this.height * ratio);
    }
    this.schedule();
  }

  /**
   * Hauteur gardée libre en haut du canevas, en pixels : l'en-tête de la page posé dessus
   * (ADR 0023 § 7). « Tout afficher » et les cadrages ne placent rien dessous. Posée par la vue,
   * qui mesure l'en-tête ; nulle sans en-tête (banc de mesure).
   */
  top = 0;

  /**
   * Pose la hauteur gardée libre. Une méthode, pas une affectation : la vue tient le moteur dans
   * un état React, qu'elle ne modifie pas elle-même.
   */
  keepTop(top: number) {
    this.top = Math.max(0, top);
  }

  get size() {
    return { width: this.width, height: this.height, top: this.top };
  }

  schedule() {
    if (!this.frame && !this.destroyed) this.frame = requestAnimationFrame(() => this.render());
  }

  /** Encre changée (réponse du cœur, région lue, annulation) : tuiles à repeindre. */
  inkChanged(rect: Rect | null, urgent: boolean) {
    this.tiles.invalidate(rect ?? undefined);
    if (urgent) this.urgent = true;
    this.visibleKey = null;
    this.schedule();
  }

  /* ---------------------------------------------------------------------- Tuiles */

  /** Chemin d'un tracé, calculé une fois (perfect-freehand coûte cher). */
  private pathOf(stroke: BoardStroke) {
    let path = this.paths.get(stroke);
    if (!path) {
      path = new Path2D(outlineToSvgPath(strokeOutline(stroke)));
      this.paths.set(stroke, path);
    }
    return path;
  }

  private colorOf(stroke: Pick<InkStroke, 'color'>) {
    return stroke.color === AUTO_COLOR ? this.colors.ink : stroke.color;
  }

  /** Tracés à peindre dans un rectangle : ceux du tableau, moins les cachés, plus ceux du geste. */
  private inkIn(rect: Rect): BoardStroke[] {
    const strokes = this.session.strokesIn(rect);
    if (!this.hidden.size && !this.extra.size) return strokes;
    const shown = strokes.filter((stroke) => !this.hidden.has(stroke.id));
    for (const stroke of this.extra.values()) if (intersects(stroke.box, rect)) shown.push(stroke);
    return shown;
  }

  /** Peint une tuile : objets en aplats de loin, puis l'encre, surligneur dessous. */
  private paintTile(level: number, tx: number, ty: number) {
    const scale = 2 ** level;
    // De loin (25 % et moins), une tuile est une image réduite (§ 6) : peinte à la densité 1,
    // même sur un écran dense. Les tracés n'y sont plus que des traits d'un pixel, et la tuile
    // pèse et coûte quatre fois moins qu'à densité 2.
    const pixels = level <= FAR_LEVEL ? TILE : this.tilePixels;
    const old = this.tiles.get(level, tx, ty);
    const canvas = old?.canvas ?? document.createElement('canvas');
    if (canvas.width !== pixels) canvas.width = canvas.height = pixels;
    const ctx = canvas.getContext('2d');
    this.tiles.set(level, tx, ty, canvas, tileBytes(pixels / TILE), this.clock);
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pixels, pixels);
    const k = (pixels / TILE) * scale;
    ctx.setTransform(k, 0, 0, k, -tx * pixels, -ty * pixels);
    const rect = tileRect(level, tx, ty);
    const colors = this.colors;
    if (level <= FAR_LEVEL)
      for (const object of this.session.objectsIn(rect)) {
        const box = reachBox(object);
        const width = box.x1 - box.x0;
        const height = box.y1 - box.y0;
        if (object.kind === 'frame' || object.kind === 'unknown') {
          ctx.strokeStyle = object.kind === 'frame' ? colors.border : colors.muted;
          ctx.lineWidth = 1 / scale;
          ctx.setLineDash([4 / scale, 3 / scale]);
          ctx.strokeRect(box.x0, box.y0, width, height);
          ctx.setLineDash([]);
          continue;
        }
        const text = object.kind === 'text';
        const decor = object.kind === 'decoration';
        ctx.fillStyle = text
          ? colors.muted
          : decor
            ? colors.tones[object.tone]
            : (colors.hues[object.hue ?? 'gray'] ?? colors.muted);
        ctx.globalAlpha = object.kind === 'note' || object.kind === 'shape' || decor ? 0.45 : 0.25;
        if (text) ctx.fillRect(box.x0, box.y0 + height / 3, width, height / 3);
        else ctx.fillRect(box.x0, box.y0, width, height);
        ctx.globalAlpha = 1;
      }
    const strokes = paintOrder(this.inkIn(rect));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // De loin, les tracés trop fins pour perfect-freehand sont des lignes, groupées par encre :
    // un seul chemin par couleur (l'ordre entre deux encres ne se voit plus à cette taille).
    const thin = new Map<string, BoardStroke[]>();
    for (const stroke of strokes) {
      if (stroke.size * scale < THIN) {
        const key = `${stroke.tool}|${stroke.color}`;
        const group = thin.get(key);
        if (group) group.push(stroke);
        else thin.set(key, [stroke]);
        continue;
      }
      const highlighter = stroke.tool === 'highlighter';
      ctx.globalAlpha = highlighter ? 0.35 : 1;
      ctx.globalCompositeOperation = highlighter ? 'multiply' : 'source-over';
      ctx.fillStyle = this.colorOf(stroke);
      ctx.fill(this.pathOf(stroke));
    }
    ctx.globalCompositeOperation = 'source-over';
    for (const group of thin.values()) {
      const first = group[0];
      ctx.globalAlpha = first.tool === 'highlighter' ? 0.35 : 1;
      ctx.strokeStyle = this.colorOf(first);
      ctx.lineWidth = Math.max(first.size, 0.75 / scale);
      // Un point n'est gardé qu'à un pixel au moins du précédent : de loin, un mot tient en
      // quelques pixels et ses trente points n'ajoutent rien à l'image.
      const step = 1 / scale;
      ctx.beginPath();
      for (const stroke of group) {
        const points = stroke.points;
        let last = points[0];
        ctx.moveTo(last.x, last.y);
        for (let n = 1; n < points.length; n++) {
          const p = points[n];
          if (n < points.length - 1 && Math.abs(p.x - last.x) + Math.abs(p.y - last.y) < step)
            continue;
          ctx.lineTo(p.x, p.y);
          last = p;
        }
        if (points.length === 1) ctx.lineTo(last.x + step / 2, last.y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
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
      const parent = this.tiles.get(level - up, Math.floor(tx / f), Math.floor(ty / f));
      if (!parent) continue;
      const part = parent.canvas.width / f;
      const sx = (((tx % f) + f) % f) * part;
      const sy = (((ty % f) + f) % f) * part;
      ctx.drawImage(parent.canvas, sx, sy, part, part, dx, dy, dw, dw);
      return;
    }
    for (let cy = 0; cy < 2; cy++)
      for (let cx = 0; cx < 2; cx++) {
        const child = this.tiles.get(level + 1, tx * 2 + cx, ty * 2 + cy);
        if (child)
          ctx.drawImage(child.canvas, dx + (cx * dw) / 2, dy + (cy * dw) / 2, dw / 2, dw / 2);
      }
  }

  /* ----------------------------------------------------------------------- Image */

  private render() {
    this.frame = 0;
    this.clock++;
    if (!this.width || !this.height) return;
    const view = this.store.get();
    const level = levelFor(view.zoom);
    const rect = viewRect(view, this.width, this.height);
    const needed = tilesFor(rect, level);
    const size = tileWorld(level);
    // Régions à lire : tout ce que couvrent les tuiles de l'écran, plus la couronne (§ 3).
    const covered = needed.length
      ? needed.reduce<Rect | null>((box, t) => union(box, tileRect(level, t.tx, t.ty)), null)!
      : rect;
    this.session.need(regionsToRead(covered, this.session.regionSummaries), {
      x: (rect.x0 + rect.x1) / 2,
      y: (rect.y0 + rect.y1) / 2,
    });
    const start = performance.now();
    const urgent = this.urgent || this.clearLive;
    this.urgent = false;
    let waiting = 0;
    let unread = 0;
    const keep = new Set<string>();
    for (const { tx, ty } of needed) {
      keep.add(tileKey(level, tx, ty));
      const tile = this.tiles.get(level, tx, ty);
      if (tile) tile.used = this.clock;
      if (tile && !tile.stale) continue;
      // Une tuile ne se peint qu'une fois lu tout ce qu'elle montre : sinon elle serait
      // incomplète, et repeinte à l'arrivée de chaque région (mesuré : de loin, où une tuile
      // couvre des dizaines de régions, la peindre au fil des lectures triplait le temps de
      // « tout afficher » à densité 2). En attendant, la tuile d'un autre palier tient sa place.
      // Une tuile déjà là se repeint tout de suite (tracé écrit, gomme) : ce qui manque arrivera.
      if (!tile && !this.session.ready(tileRect(level, tx, ty))) unread++;
      // Après un tracé ou un coup de gomme, ses tuiles se repeignent sans attendre le budget.
      else if ((urgent && tile) || performance.now() - start < BUDGET_MS)
        this.paintTile(level, tx, ty);
      else waiting++;
    }
    const ctx = this.els.composite.getContext('2d');
    const r = this.ratio;
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.els.composite.width, this.els.composite.height);
      const screen = size * view.zoom * r;
      for (const { tx, ty } of needed) {
        const dx = (tx * size * view.zoom + view.tx) * r;
        const dy = (ty * size * view.zoom + view.ty) * r;
        const tile = this.tiles.get(level, tx, ty);
        if (tile) ctx.drawImage(tile.canvas, dx, dy, screen, screen);
        else this.standIn(ctx, level, tx, ty, dx, dy, screen);
      }
      // De loin, les connecteurs sont des traits droits, avec l'encre ; de près, du SVG. Entre
      // leurs derniers points connus, que chaque écriture d'un objet relié tient à jour
      // (`session.commit`) ; en pointillés quand un bout a disparu (§ 3), en un second chemin.
      const connectors = level <= FAR_LEVEL ? this.session.shownConnectors() : [];
      if (connectors.length) {
        ctx.setTransform(r * view.zoom, 0, 0, r * view.zoom, r * view.tx, r * view.ty);
        ctx.strokeStyle = this.colors.muted;
        ctx.lineWidth = 1 / view.zoom;
        for (const lost of [false, true]) {
          ctx.setLineDash(lost ? [2 / view.zoom, 4 / view.zoom] : []);
          ctx.beginPath();
          for (const connector of connectors) {
            const a = connector.from.point;
            const b = connector.to.point;
            if (!a || !b) continue;
            const gone = this.session.isLoose(connector.from) || this.session.isLoose(connector.to);
            if (gone !== lost) continue;
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
          }
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    }
    this.tiles.evict(keep);
    this.place(view);
    this.emitVisible(level, rect);

    if (this.clearLive) {
      this.clearLive = false;
      this.liveContext();
      this.drawPreview();
    }
    if (this.first) {
      this.first = false;
      requestAnimationFrame(() => this.hooks.onFirstFrame?.());
    }
    // Tuiles en retard sur le budget : image suivante. Régions pas encore lues : leur arrivée
    // relance le dessin (`inkChanged`), sans tourner à vide en attendant.
    if (waiting) this.schedule();
    else if (!unread && this.idle.length) {
      const done = this.idle;
      this.idle = [];
      requestAnimationFrame(() => done.forEach((resolve) => resolve()));
    }
  }

  /** Couches HTML et motif du fond : ils suivent la vue, hors de React. */
  private place(view: View) {
    const { layer, overlay, pattern } = this.els;
    // Pendant un zoom, l'ombre des décorations s'efface (`.zooming`, `whiteboard.css`) : un filtre
    // se recalcule à chaque échelle, ce qui triplait la durée du geste dans WebKit.
    if (this.placedZoom && view.zoom !== this.placedZoom) {
      layer.classList.add('zooming');
      clearTimeout(this.zoomRest);
      this.zoomRest = setTimeout(() => layer.classList.remove('zooming'), ZOOM_REST);
    }
    this.placedZoom = view.zoom;
    layer.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.zoom})`;
    overlay.style.transform = `translate(${view.tx}px, ${view.ty}px)`;
    // Motif du fond : son pas double tant qu'il serait trop serré à l'écran. Posé en style sur
    // son élément, pas en variable sur le canevas : une variable héritée ferait recalculer le
    // style de tous les objets montés à chaque image.
    let step = PATTERN_STEP * view.zoom;
    while (step < 16) step *= 2;
    pattern.style.backgroundSize = `${step}px ${step}px`;
    pattern.style.backgroundPosition = `${view.tx % step}px ${view.ty % step}px`;
  }

  /** Objets à monter : ceux des alentours de l'écran, donnés à React quand la liste change. */
  private emitVisible(level: number, rect: Rect) {
    const far = level <= FAR_LEVEL;
    const margin = Math.max(rect.x1 - rect.x0, rect.y1 - rect.y0) * 0.25;
    const around = grown(rect, margin);
    // Un texte compte pour toute sa hauteur : il reste monté quand on descend dedans. Par son
    // estimation seule : à chaque image, on ne demande pas sa hauteur à l'écran (mise en page).
    const objects = far ? [] : this.session.objectsIn(around);
    const connectors = far ? [] : this.connectorsNear(around, objects);
    const key = far
      ? 'far'
      : `${this.session.snapshot()}|${objects.map((o) => o.id).join(',')}|${connectors.map((c) => c.id).join(',')}`;
    if (key === this.visibleKey) return;
    this.visibleKey = key;
    this.hooks.onVisible({ objects, connectors });
  }

  /**
   * Connecteurs à monter : ceux dont un objet est monté, et ceux dont les derniers points connus
   * encadrent une partie des alentours de l'écran (un trait qui le traverse, ses deux objets
   * plus loin). Tous sont dans l'enveloppe : sans ce tri, un grand tableau monterait les siens
   * partout, à l'écran ou non.
   */
  private connectorsNear(around: Rect, objects: readonly BoardObject[]): BoardConnector[] {
    const all = this.session.shownConnectors();
    if (!all.length) return all;
    const shown = new Set(objects.map((o) => o.id));
    return all.filter((connector) => {
      if (shown.has(connector.from.item ?? '') || shown.has(connector.to.item ?? '')) return true;
      const box = connectorBox(connector);
      return !!box && intersects(box, around);
    });
  }

  /** Liste des objets à monter, recalculée tout de suite (le tableau vient de changer). */
  private syncVisible() {
    if (this.destroyed || !this.width || !this.height) return;
    const view = this.store.get();
    this.emitVisible(levelFor(view.zoom), viewRect(view, this.width, this.height));
  }

  /**
   * Hauteur affichée d'un objet, en unités du plan : celle qu'il porte, sinon celle que l'écran
   * a donnée à son texte (un texte grandit vers le bas, § 3). `null` : pas monté.
   */
  heightOf = (object: BoardObject): number | null => {
    if (object.height !== null) return object.height;
    const element = this.els.layer.querySelector<HTMLElement>(
      `[data-id="${CSS.escape(object.id)}"]`,
    );
    return element && element.offsetHeight > 0 ? element.offsetHeight : null;
  };

  /** Se résout à l'image qui suit celle où tout ce que montre la vue est lu et peint. */
  painted() {
    return new Promise<void>((resolve) => {
      this.idle.push(resolve);
      this.schedule();
    });
  }

  stats(): EngineStats {
    return {
      tiles: this.tiles.size,
      tileBytes: this.tiles.bytes,
      tileBudget: this.tiles.budget,
      evicted: this.tiles.evicted,
      regions: this.session.loadedRegions,
      view: this.store.get(),
    };
  }

  /* ------------------------------------------------------------------------- Vue */

  setView(next: View) {
    cancelAnimationFrame(this.tween);
    this.store.set(clampView({ ...next, zoom: clampZoom(next.zoom) }, this.width, this.height));
    this.schedule();
  }

  /**
   * Amène la vue à une autre, par une transition à la vitesse du thème ; d'un coup si les
   * animations sont coupées (`ms` à 0, § 6 : « déplacements de la vue sans transition »).
   */
  moveTo(target: View, ms: number) {
    cancelAnimationFrame(this.tween);
    if (!(ms > 0)) return this.setView(target);
    const from = this.store.get();
    const to = clampView({ ...target, zoom: clampZoom(target.zoom) }, this.width, this.height);
    const start = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / ms);
      const e = 1 - (1 - t) ** 3;
      // Le zoom s'interpole en échelle géométrique : la vitesse perçue reste constante.
      const zoom = from.zoom * (to.zoom / from.zoom) ** e;
      const cx = (v: View) => (this.width / 2 - v.tx) / v.zoom;
      const cy = (v: View) => (this.height / 2 - v.ty) / v.zoom;
      const x = cx(from) + (cx(to) - cx(from)) * e;
      const y = cy(from) + (cy(to) - cy(from)) * e;
      this.store.set({ zoom, tx: this.width / 2 - x * zoom, ty: this.height / 2 - y * zoom });
      this.schedule();
      if (t < 1 && !this.destroyed) this.tween = requestAnimationFrame(step);
    };
    this.tween = requestAnimationFrame(step);
  }

  /** Zoom sous le pointeur (coordonnées de l'élément), borné de 2 % à 800 %. */
  zoomAround(factor: number, px = this.width / 2, py = this.height / 2) {
    const view = this.store.get();
    this.setView(zoomAt(view, px, py, view.zoom * factor));
  }

  panBy(dx: number, dy: number) {
    const view = this.store.get();
    this.setView({ ...view, tx: view.tx + dx, ty: view.ty + dy });
  }

  /** Vue qui montre tout le tableau, d'après les bornes des régions et des cadres ; `null` : vide. */
  fitView(): View | null {
    const bounds = this.session.bounds();
    return bounds && fitRect(bounds, this.width, this.height, undefined, this.top);
  }

  /**
   * Molette : défilement (Maj : horizontal) ; Ctrl ou ⌘ (et pincement du pavé) : zoom sous le
   * pointeur, au pas de d3-zoom (pincement ×10 sous macOS), comme au mode `board`.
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
    } else if (event.shiftKey) this.panBy(-(event.deltaY || event.deltaX), 0);
    else this.panBy(-event.deltaX, -event.deltaY);
  }

  /* ---------------------------------------------------------------- Canevas du dessus */

  private liveContext() {
    const canvas = this.els.live;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const { tx, ty, zoom } = this.store.get();
    const r = this.ratio;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(r * zoom, 0, 0, r * zoom, r * tx, r * ty);
    return ctx;
  }

  private drawLive(stroke: InkStroke) {
    const ctx = this.liveContext();
    if (ctx) drawStroke(ctx, { ...stroke, color: this.colorOf(stroke) }, false);
  }

  /** Boucle du lasso ou rectangle de la sélection, en pointillés à l'accent du thème. */
  private drawLoop(points: Point[]) {
    const ctx = this.liveContext();
    if (!ctx) return;
    const zoom = this.store.get().zoom;
    ctx.setLineDash([8 / zoom, 6 / zoom]);
    ctx.lineWidth = 1.5 / zoom;
    ctx.strokeStyle = this.colors.accent;
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** Cercle de la gomme, pour voir ce qu'elle va prendre. */
  private drawEraser(point: Point) {
    const ctx = this.liveContext();
    if (!ctx) return;
    const zoom = this.store.get().zoom;
    ctx.lineWidth = 1.5 / zoom;
    ctx.strokeStyle = this.colors.muted;
    ctx.beginPath();
    ctx.arc(point.x, point.y, ERASER_RADIUS / zoom, 0, Math.PI * 2);
    ctx.stroke();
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

  /* ---------------------------------------------------------------------- Gestes */

  /** Un geste est-il en cours (tracé, gomme, lasso) ? Lu par la vue avant de changer d'outil. */
  get busy() {
    return !!this.gesture && this.gesture.kind !== 'pan' && this.gesture.kind !== 'pinch';
  }

  private stopHold() {
    const g = this.gesture;
    if (g?.kind === 'stroke' && g.hold) {
      clearTimeout(g.hold.timer);
      g.hold = undefined;
    }
  }

  /** Tracé tenu immobile : s'il ressemble à une forme, il devient cette forme, nette. */
  private armHold(g: Extract<Gesture, { kind: 'stroke' }>, anchor: Point) {
    this.stopHold();
    g.hold = {
      anchor,
      timer: setTimeout(() => {
        if (this.gesture !== g) return;
        // Reconnue à l'échelle de l'écran : ses seuils sont en pixels, pas en unités du plan.
        const shape = recognizeShape(g.stroke.points, this.store.get().zoom);
        if (!shape) return;
        g.stroke.points = shape.points;
        g.shaped = true;
        this.drawLive(g.stroke);
      }, HOLD_MS),
    };
  }

  /**
   * Redresse des tracés déjà posés (#702) : chacun devient la forme que la tenue immobile en
   * aurait faite, **à l'échelle de l'écran au moment du geste**, comme `armHold` (mêmes seuils en
   * pixels : ce qui se reconnaît est ce que l'on voit). Un tracé qui ne ressemble à rien, qui est
   * déjà cette forme, qui n'est pas lu ici, dont un point est illisible ou dont la forme sortirait
   * du plan reste tel quel.
   *
   * Le tracé garde son identifiant, sa clé d'empilement, son outil, sa couleur, son épaisseur et
   * ses champs inconnus : c'est le même objet, réécrit entier, comme un tracé déplacé. L'autre
   * appareil le reçoit à la place de l'ancien, sans doublon. Tous partent dans **une seule
   * écriture**, donc un seul geste à annuler ; rien n'est écrit si rien ne change.
   *
   * Rend `found`, le nombre de tracés redressés et envoyés, et `kept`, le nombre de ceux que le
   * cœur a gardés, connu une fois l'écriture finie : zéro si elle est refusée (la session remet
   * alors les tracés d'origine et le dit). C'est `kept` qui s'annonce, pas `found`.
   */
  straighten(ids: Iterable<string>): { found: number; kept: Promise<number> } {
    if (this.tools.locked) return { found: 0, kept: Promise.resolve(0) };
    const zoom = this.store.get().zoom;
    const put: BoardStroke[] = [];
    for (const id of ids) {
      const stroke = this.session.stroke(id);
      if (!stroke?.intact) continue;
      const shape = straighten(stroke.points, zoom);
      if (!shape) continue;
      const next = boardStroke({ ...stroke, points: shape.points }, stroke);
      // La pointe d'une flèche ou un sommet rendu net peut dépasser le tracé d'origine : au bord
      // du plan, il reste tel quel plutôt que d'être refusé par le cœur (§ 3).
      if (insidePlane(next.box)) put.push(next);
    }
    // Sans tracé à écrire, `commit` ne fait rien : ni écriture, ni geste à annuler.
    const kept = this.session
      .commit({ remove: [], put })
      .then(
        () => put.filter((next) => this.session.stroke(next.id)?.points === next.points).length,
      );
    return { found: put.length, kept };
  }

  /** Abandonne le geste en cours sans rien écrire (second contact, annulation du pointeur). */
  cancel() {
    this.stopHold();
    const g = this.gesture;
    this.gesture = null;
    if (g?.kind === 'erase') this.dropOverlay();
    // Déplacement abandonné : ce qui était tiré revient à sa place, rien n'est écrit.
    if (g?.kind === 'drag' && g.moved) this.hooks.onDrag?.(0, 0, false);
    if (g?.kind === 'link') this.emitLink(g, 'cancel');
    this.lastDrag = null;
    this.liveContext();
    this.drawPreview();
  }

  private dropOverlay() {
    let box: Rect | null = null;
    for (const id of this.hidden) {
      const stroke = this.session.stroke(id);
      if (stroke) box = union(box, stroke.box);
    }
    for (const stroke of this.extra.values()) box = union(box, stroke.box);
    this.hidden.clear();
    this.extra.clear();
    if (box) this.inkChanged(box, true);
  }

  /** Deux doigts : le tracé commencé est abandonné, la vue se pince. */
  private startPinch() {
    this.cancel();
    const [a, b] = [...this.touches.values()];
    this.gesture = {
      kind: 'pinch',
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      zoom: this.store.get().zoom,
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
    };
  }

  pointerDown(event: PointerEvent) {
    const pen = event.pointerType === 'pen';
    const touch = event.pointerType === 'touch';
    if (pen) this.hooks.onPen?.();
    if (touch) {
      // Stylet en train d'écrire : la paume, même à deux contacts, ne pince pas la vue.
      const g = this.gesture;
      if (g && 'pointerType' in g && g.pointerType === 'pen') return;
      this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.touches.size === 2) return this.startPinch();
      if (this.touches.size > 2) return;
    }
    if (event.button !== 0 && event.button !== 1) return;
    const { tools } = this;
    const current = this.gesture;
    if (current) {
      // Rejet de la paume : la paume posée avant le stylet a commencé un geste, le stylet le
      // remplace ; sinon, un second contact pendant un geste est ignoré.
      const byPalm = 'pointerType' in current && current.pointerType !== 'pen';
      if (!(pen && (byPalm || current.kind === 'pan'))) return;
      this.cancel();
    }
    event.preventDefault();
    this.els.live.setPointerCapture?.(event.pointerId);
    const erasing = tools.tool === 'eraser' || (pen && (event.buttons & PEN_ERASER_BUTTON) !== 0);
    const moves =
      this.space ||
      event.button === 1 ||
      tools.tool === 'hand' ||
      // « Stylet seulement » : le doigt déplace la vue.
      (touch && tools.penOnly) ||
      // Lecture seule : rien ne se dessine, ne s'efface ni ne se choisit.
      tools.locked;
    if (moves) {
      this.gesture = {
        kind: 'pan',
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
      };
      return;
    }
    const point = this.toPoint(event);
    const { pointerId, pointerType } = event;
    if (erasing) {
      this.gesture = { kind: 'erase', pointerId, pointerType, last: point };
      this.eraseAt(point);
      this.drawEraser(point);
      return;
    }
    if (PLACING[tools.tool]) {
      const what: Placeable =
        tools.tool === 'shape' && tools.frame ? 'frame' : (tools.tool as Placeable);
      this.gesture = { kind: 'place', pointerId, pointerType, what, from: point, to: point };
      return;
    }
    if (tools.tool === 'connector') {
      // Parti d'un objet : le lien se tire vers un autre. Dans le vide : rien ne commence.
      const from = this.objectUnder(point);
      if (!from) return;
      this.gesture = {
        kind: 'link',
        pointerId,
        pointerType,
        from: from.id,
        start: point,
        point,
        moved: false,
      };
      this.emitLink(this.gesture, 'move');
      return;
    }
    if (tools.tool === 'select') {
      // Sur un tracé, un connecteur ou un objet : il est pris, et le geste le déplace. Dans le
      // vide : un rectangle de sélection.
      const hit = this.pick(point, touch);
      if (hit) {
        const again = this.selection.length === 1 && this.selection[0] === hit ? hit : null;
        this.hooks.onSelect([hit]);
        this.gesture = { kind: 'drag', pointerId, pointerType, from: point, moved: false, again };
        return;
      }
    }
    if (tools.tool === 'lasso' || tools.tool === 'select') {
      const shape = tools.tool === 'lasso' ? 'lasso' : 'box';
      this.gesture = { kind: 'loop', pointerId, pointerType, shape, points: [point] };
      return;
    }
    const highlighter = tools.tool === 'highlighter';
    const zoom = this.store.get().zoom;
    // Épaisseur choisie à l'écran : le tracé garde l'air voulu au zoom du moment.
    const size = Math.round(((highlighter ? tools.size * 3 : tools.size) / zoom) * 1e4) / 1e4;
    const stroke: InkStroke = {
      id: crypto.randomUUID(),
      tool: tools.tool as InkTool,
      color: highlighter ? tools.highlight : tools.ink,
      size: Math.max(0.01, size),
      points: [this.planePoint(point, size)],
    };
    this.gesture = { kind: 'stroke', pointerId, pointerType, stroke };
    this.drawLive(stroke);
  }

  /** Un point gardé dans le plan : au bord, le tracé s'arrête au lieu d'être refusé par le cœur. */
  private planePoint(p: InkPoint, size: number): InkPoint {
    return {
      x: round2(clampToPlane(p.x, size)),
      y: round2(clampToPlane(p.y, size)),
      p: Math.round(p.p * 100) / 100,
    };
  }

  pointerMove(event: PointerEvent) {
    if (event.pointerType === 'touch' && this.touches.has(event.pointerId))
      this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = this.gesture;
    // Un stylet qui survole le tableau suffit à le détecter.
    if (!g && event.pointerType === 'pen') this.hooks.onPen?.();
    if (!g) return;
    if (g.kind === 'pinch') {
      if (this.touches.size < 2) return;
      const [a, b] = [...this.touches.values()];
      const box = this.els.root.getBoundingClientRect();
      const x = (a.x + b.x) / 2;
      const y = (a.y + b.y) / 2;
      const view = this.store.get();
      const zoom = g.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / g.distance);
      const moved = { ...view, tx: view.tx + x - g.x, ty: view.ty + y - g.y };
      this.setView(zoomAt(moved, x - box.left, y - box.top, zoom));
      g.x = x;
      g.y = y;
      return;
    }
    if (g.pointerId !== event.pointerId) return;
    if (g.kind === 'pan') {
      this.panBy(event.clientX - g.x, event.clientY - g.y);
      g.x = event.clientX;
      g.y = event.clientY;
      return;
    }
    // Les évènements regroupés donnent tous les points captés (120 à 240 Hz pour un stylet).
    const coalesced = event.getCoalescedEvents?.() ?? [];
    const events = coalesced.length ? coalesced : [event];
    if (g.kind === 'loop') {
      const point = this.toPoint(event);
      if (g.shape === 'lasso') for (const e of events) g.points.push(this.toPoint(e));
      else g.points[1] = point;
      this.drawLoop(g.shape === 'lasso' ? g.points : boxLoop(g.points[0], point));
      return;
    }
    if (g.kind === 'place') {
      g.to = this.toPoint(event);
      // Un texte se pose d'un clic : il n'a pas de hauteur à tirer.
      if (g.what !== 'text') this.drawLoop(boxLoop(g.from, g.to));
      return;
    }
    if (g.kind === 'drag') {
      const point = this.toPoint(event);
      const zoom = this.store.get().zoom;
      if (!g.moved && Math.hypot(point.x - g.from.x, point.y - g.from.y) * zoom < TAP) return;
      g.moved = true;
      this.lastDrag = { x: point.x - g.from.x, y: point.y - g.from.y };
      this.hooks.onDrag?.(this.lastDrag.x, this.lastDrag.y, false);
      return;
    }
    if (g.kind === 'link') {
      g.point = this.toPoint(event);
      const zoom = this.store.get().zoom;
      if (Math.hypot(g.point.x - g.start.x, g.point.y - g.start.y) * zoom >= TAP) g.moved = true;
      this.emitLink(g, 'move');
      return;
    }
    if (g.kind === 'erase') {
      // La gomme passe par tous les points entre deux positions du pointeur : un geste rapide
      // ne saute pas par-dessus un tracé.
      const step = ERASER_RADIUS / this.store.get().zoom;
      for (const e of events) {
        const to = this.toPoint(e);
        const distance = Math.hypot(to.x - g.last.x, to.y - g.last.y);
        const count = Math.max(1, Math.ceil(distance / step));
        for (let n = 1; n <= count; n++)
          this.eraseAt({
            x: g.last.x + ((to.x - g.last.x) * n) / count,
            y: g.last.y + ((to.y - g.last.y) * n) / count,
            p: 0.5,
          });
        g.last = to;
      }
      this.drawEraser(this.toPoint(event));
      return;
    }
    // Forme posée : elle ne bouge plus jusqu'au relâchement.
    if (g.shaped) return;
    const list = g.stroke.points;
    const zoom = this.store.get().zoom;
    for (const e of events) {
      const p = this.planePoint(this.toPoint(e), g.stroke.size);
      const end = list[list.length - 1];
      if (Math.hypot(p.x - end.x, p.y - end.y) >= 0.5 / zoom) list.push(p);
    }
    // Seul le tracé en cours est redessiné.
    this.drawLive(g.stroke);
    this.hooks.onStrokeTime?.(event.timeStamp);
    // Le maintien repart dès que le stylet bouge vraiment.
    if (this.tools.shapes) {
      const last = list[list.length - 1];
      const hold = g.hold;
      if (
        !hold ||
        Math.hypot(last.x - hold.anchor.x, last.y - hold.anchor.y) * zoom > HOLD_TOLERANCE
      )
        this.armHold(g, last);
    }
  }

  pointerUp(event: PointerEvent, cancelled = false) {
    this.touches.delete(event.pointerId);
    const g = this.gesture;
    if (!g) return;
    if (g.kind === 'pinch') {
      if (this.touches.size < 2) this.gesture = null;
      return;
    }
    if (g.pointerId !== event.pointerId) return;
    if (cancelled) return this.cancel();
    this.finish();
  }

  /**
   * Termine le geste en cours et l'écrit : au relâchement, et quand la page se quitte en plein
   * tracé (`usePendingEdit`), pour que rien de ce qui est dessiné ne reste seulement à l'écran.
   */
  finish() {
    const g = this.gesture;
    if (!g) return;
    this.stopHold();
    this.gesture = null;
    if (g.kind === 'pan' || g.kind === 'pinch') return;
    if (g.kind === 'loop') {
      this.liveContext();
      this.drawPreview();
      return this.hooks.onSelect(this.loopSelection(g.shape, g.points, g.pointerType === 'touch'));
    }
    if (g.kind === 'place') {
      this.liveContext();
      const zoom = this.store.get().zoom;
      const tap =
        g.what === 'text' ||
        (Math.abs(g.to.x - g.from.x) * zoom < TAP && Math.abs(g.to.y - g.from.y) * zoom < TAP);
      const rect = {
        x0: Math.min(g.from.x, g.to.x),
        y0: Math.min(g.from.y, g.to.y),
        x1: Math.max(g.from.x, g.to.x),
        y1: Math.max(g.from.y, g.to.y),
      };
      return this.hooks.onPlace?.(g.what, tap ? { x: g.from.x, y: g.from.y } : rect);
    }
    if (g.kind === 'drag') {
      if (g.moved && this.lastDrag) this.hooks.onDrag?.(this.lastDrag.x, this.lastDrag.y, true);
      else if (!g.moved && g.again) this.hooks.onTap?.(g.again);
      this.lastDrag = null;
      return;
    }
    if (g.kind === 'link') return this.emitLink(g, 'end');
    if (g.kind === 'erase') {
      const patch: StrokePatch = { remove: [], put: [...this.extra.values()] };
      for (const id of this.hidden) if (!this.extra.has(id)) patch.remove.push(id);
      this.hidden.clear();
      this.extra.clear();
      this.clearLive = true;
      void this.session.commit(patch);
      this.schedule();
      return;
    }
    // Le tracé reste sur le canevas du dessus jusqu'à ce que sa tuile soit repeinte.
    this.clearLive = true;
    void this.session.commit({ remove: [], put: [boardStroke(g.stroke)] });
    this.hooks.onDrawn?.();
    this.schedule();
  }

  /** Efface sous la gomme : par tracé entier, ou la seule partie touchée (les morceaux restent). */
  private eraseAt(point: InkPoint) {
    const radius = ERASER_RADIUS / this.store.get().zoom;
    const around = {
      x0: point.x - radius,
      y0: point.y - radius,
      x1: point.x + radius,
      y1: point.y + radius,
    };
    let box: Rect | null = null;
    for (const stroke of this.inkIn(around)) {
      // Tracé illisible en partie : aucun outil ne le prend (le réécrire perdrait un point).
      if (!stroke.intact || !strokeHit(stroke, point, radius)) continue;
      box = union(box, stroke.box);
      const piece = this.extra.get(stroke.id) === stroke;
      if (piece) this.extra.delete(stroke.id);
      else this.hidden.add(stroke.id);
      if (this.tools.eraser !== 'area') continue;
      // Le premier morceau garde l'identifiant du tracé, les suivants en reçoivent un.
      for (const part of eraseArea([stroke], point, radius))
        this.extra.set(part.id, boardStroke(part, stroke));
    }
    if (box) this.inkChanged(box, true);
  }

  /** Sélection du moment, que la vue recopie : un toucher de ce qui est déjà choisi seul l'ouvre. */
  private selection: readonly string[] = [];
  setSelection(ids: readonly string[]) {
    this.selection = ids;
  }

  private emitLink(g: Extract<Gesture, { kind: 'link' }>, phase: LinkGesture['phase']) {
    this.hooks.onLink?.({
      phase,
      from: g.from,
      point: g.point,
      over: phase === 'cancel' ? null : (this.objectUnder(g.point)?.id ?? null),
      moved: g.moved,
    });
  }

  /** Objet du dessus sous un point du plan, sans regarder l'encre : ce qu'un connecteur relie. */
  objectUnder(point: Point): BoardObject | null {
    const zoom = this.store.get().zoom;
    if (levelFor(zoom) <= FAR_LEVEL) return null;
    const reach = 4 / zoom;
    const around = {
      x0: point.x - reach,
      y0: point.y - reach,
      x1: point.x + reach,
      y1: point.y + reach,
    };
    const objects = this.session.objectsIn(grown(around, TITLE_REACH), this.heightOf);
    return objectAt(objects, point, this.heightOf, reach);
  }

  /** Point du plan sous un évènement du pointeur. */
  pointAt(event: { clientX: number; clientY: number }): Point {
    const rect = this.els.live.getBoundingClientRect();
    const { tx, ty, zoom } = this.store.get();
    return {
      x: (event.clientX - rect.left - tx) / zoom,
      y: (event.clientY - rect.top - ty) / zoom,
    };
  }

  /**
   * Ce qui est sous un point : le tracé du dessus d'abord (l'encre est dessinée au-dessus des
   * objets) ; puis un connecteur touché de près ; puis l'objet du dessus ; puis, là où il n'y a
   * pas d'objet, un connecteur touché de plus loin au doigt (`coarse`) : sa zone de prise fait
   * 44 px sans empêcher de prendre l'objet qu'il traverse. Un tracé illisible en partie n'est pas
   * pris.
   */
  pick(point: Point, coarse = false): string | null {
    const zoom = this.store.get().zoom;
    const reach = 4 / zoom;
    const around = {
      x0: point.x - reach,
      y0: point.y - reach,
      x1: point.x + reach,
      y1: point.y + reach,
    };
    const under = this.session
      .strokesIn(around)
      .filter((s) => s.intact && strokeHit(s, { ...point, p: 0.5 }, reach));
    const top = under[under.length - 1];
    if (top) return top.id;
    // De loin, les objets ne sont que des aplats dans les tuiles : rien à prendre.
    if (levelFor(zoom) <= FAR_LEVEL) return null;
    const connectors = this.session.shownConnectors();
    const line = (pixels: number) =>
      connectorAt(connectors, point, pixels / zoom, this.findObject, this.heightOf);
    const near = line(LINE_REACH);
    // Marge : le titre d'un cadre est posé au-dessus de sa boîte.
    const objects = this.session.objectsIn(grown(around, TITLE_REACH), this.heightOf);
    const object = objectAt(objects, point, this.heightOf, reach);
    // Un connecteur touché de près passe avant l'objet qu'il traverse s'il est dessiné au-dessus
    // de lui ; caché dessous (clé `z` plus basse), il laisse l'objet se prendre.
    if (near && (!object || byStack(near, object) > 0)) return near.id;
    if (object) return object.id;
    return coarse ? (line(LINE_REACH_COARSE)?.id ?? null) : null;
  }

  private findObject = (id: string) => this.session.object(id) ?? null;

  private loopSelection(shape: 'lasso' | 'box', points: Point[], coarse: boolean): string[] {
    const zoom = this.store.get().zoom;
    const loop = shape === 'lasso' ? points : boxLoop(points[0], points[1] ?? points[0]);
    let box: Rect | null = null;
    for (const p of loop) box = union(box, { x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    if (!box) return [];
    const tap = (box.x1 - box.x0) * zoom < TAP && (box.y1 - box.y0) * zoom < TAP;
    if (tap) {
      // Un toucher prend ce qui est dessous, celui du dessus d'abord.
      const hit = this.pick(points[0], coarse);
      return hit ? [hit] : [];
    }
    const strokes = strokesInLasso(
      this.session.strokesIn(box).filter((s) => s.intact),
      loop,
    );
    if (levelFor(zoom) <= FAR_LEVEL) return strokes;
    // Par ce que chaque objet occupe (`objectsIn`), comme le toucher : un texte haut encadré du
    // milieu au bas est pris, son centre étant dans la boucle. Un connecteur, par le milieu de
    // son tracé.
    return [
      ...strokes,
      ...objectsInLoop(this.session.objectsIn(box, this.heightOf), loop, this.heightOf),
      ...connectorsInLoop(this.session.shownConnectors(), loop, this.findObject, this.heightOf),
    ];
  }

  /* ------------------------------------------------------------------- Sélection */

  /**
   * Aperçu d'un geste sur la sélection (déplacer, redimensionner, pivoter) : les tracés choisis
   * quittent les tuiles et suivent la transformation sur le canevas du dessus. `null` : fin de
   * l'aperçu, les tracés reviennent (transformés ou non, selon ce que la vue a écrit).
   */
  previewSelection(ids: ReadonlySet<string> | null, transform: Transform | null) {
    if (!ids || !transform) {
      if (!this.preview) return;
      const strokes = this.preview.strokes;
      this.preview = null;
      for (const stroke of strokes) this.hidden.delete(stroke.id);
      this.transform = null;
      this.liveContext();
      this.inkChanged(
        strokes.reduce<Rect | null>((b, s) => union(b, s.box), null),
        true,
      );
      return;
    }
    if (!this.preview || this.preview.ids !== ids) {
      const strokes = [...ids]
        .map((id) => this.session.stroke(id))
        .filter((s): s is BoardStroke => !!s);
      this.preview = { ids, strokes };
      for (const stroke of strokes) this.hidden.add(stroke.id);
      this.inkChanged(
        strokes.reduce<Rect | null>((b, s) => union(b, s.box), null),
        true,
      );
    }
    this.transform = transform;
    this.drawPreview();
  }

  /** Les tracés de la sélection, transformés par le canevas : leurs chemins ne sont pas recalculés. */
  private drawPreview() {
    const { preview, transform: t } = this;
    if (!preview || !t) return;
    const ctx = this.liveContext();
    if (!ctx) return;
    ctx.translate(t.origin.x + t.dx, t.origin.y + t.dy);
    ctx.rotate(t.angle);
    ctx.scale(t.scale, t.scale);
    ctx.translate(-t.origin.x, -t.origin.y);
    for (const stroke of paintOrder(preview.strokes)) {
      const highlighter = stroke.tool === 'highlighter';
      ctx.globalAlpha = highlighter ? 0.35 : 1;
      ctx.fillStyle = this.colorOf(stroke);
      ctx.fill(this.pathOf(stroke));
    }
    ctx.globalAlpha = 1;
  }
}

/** Rectangle de la sélection, en boucle fermée pour `strokesInLasso`. */
function boxLoop(a: Point, b: Point): Point[] {
  return [
    { x: a.x, y: a.y },
    { x: b.x, y: a.y },
    { x: b.x, y: b.y },
    { x: a.x, y: b.y },
  ];
}
