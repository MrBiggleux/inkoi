import { useStore, ViewportPortal } from '@xyflow/react';
import {
  memo,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { useReactFlow } from '@xyflow/react';
import { AUTO_COLOR, strokePath } from '@/features/ink/drawingSvg';
import { eraseArea, type EraserMode } from '@/features/ink/eraser';
import {
  IDENTITY,
  selectionBounds,
  strokesInLasso,
  transformStrokes,
  type Bounds,
  type Point,
} from '@/features/ink/lasso';
import { recognizeShape } from '@/features/ink/shapes';
import { drawStroke, paintOrder, strokeHit } from '@/features/ink/strokes';
import { useT } from '@/i18n';
import { uid } from '@/lib/id';
import type { InkPoint, InkStroke } from '@/lib/types';
import { nodesInLasso } from './board';
import type { DiagramNode } from './model';

/** Outils du tableau blanc : sélection (formes) et outils d'encre des carnets. */
export type BoardTool = 'select' | 'pen' | 'highlighter' | 'eraser' | 'lasso';

/** Maintien immobile qui transforme le tracé en forme nette, comme dans les carnets (#106). */
const HOLD_MS = 550;
const HOLD_TOLERANCE = 4;
/** Bouton « gomme » de certains stylets. */
const PEN_ERASER_BUTTON = 32;
/** Rayons de la gomme, en pixels à l'écran. */
const STROKE_ERASER = 14;
const AREA_ERASER = 12;
/** Boucle plus petite qu'un toucher : la sélection est vidée. */
const TAP = 6;

export interface BoardInkProps {
  tool: BoardTool;
  color: string;
  size: number;
  eraser: EraserMode;
  shapes: boolean;
  strokes: InkStroke[];
  nodes: DiagramNode[];
  selection: ReadonlySet<string>;
  selectedNodes: ReadonlySet<string>;
  onStrokes: (next: InkStroke[]) => void;
  onSelect: (strokeIds: string[], nodeIds: string[]) => void;
  /** Déplace la sélection (tracés et formes) d'un écart, en coordonnées du canevas. */
  onMove: (dx: number, dy: number) => void;
  /** Horodatage d'un point dessiné (mesure de la latence, réglage des outils de développement). */
  onStrokeTime?: (timeStamp: number) => void;
}

type Gesture =
  | {
      kind: 'stroke';
      pointerId: number;
      stroke: InkStroke;
      hold?: { anchor: InkPoint; timer: number };
      shaped?: boolean;
    }
  | { kind: 'erase'; pointerId: number; draft: InkStroke[] }
  | { kind: 'lasso'; pointerId: number; points: Point[] }
  | { kind: 'move'; pointerId: number; from: Point; dx: number; dy: number };

/** Chemins SVG des tracés, calculés une fois par tracé (perfect-freehand coûte cher). */
const PATHS = new WeakMap<InkStroke, string>();
const pathOf = (stroke: InkStroke) => {
  let d = PATHS.get(stroke);
  if (d === undefined) PATHS.set(stroke, (d = strokePath(stroke)));
  return d;
};

/**
 * Tracés terminés, dans le repère du canevas (ils suivent le zoom et le déplacement). Astuce
 * React : en `memo`, ce calque ne se redessine pas pendant un tracé, qui vit sur le canevas.
 */
const StrokeLayer = memo(function StrokeLayer({
  strokes,
  box,
}: {
  strokes: readonly InkStroke[];
  box: Bounds | null;
}) {
  return (
    <svg className="dg-ink" width={1} height={1} aria-hidden>
      {paintOrder(strokes).map((s) => (
        <path
          key={s.id}
          d={pathOf(s)}
          // Couleur de contenu (contentColors.ts) ; « automatique » suit le texte du thème.
          fill={s.color}
          fillOpacity={s.tool === 'highlighter' ? 0.35 : undefined}
        />
      ))}
      {box && (
        <rect
          className="dg-ink-selection"
          x={box.x - 6}
          y={box.y - 6}
          width={box.width + 12}
          height={box.height + 12}
          rx={6}
        />
      )}
    </svg>
  );
});

/** Boîte qui englobe la sélection : tracés et formes. */
function unionBounds(
  strokes: readonly InkStroke[],
  selection: ReadonlySet<string>,
  nodes: readonly DiagramNode[],
  selectedNodes: ReadonlySet<string>,
): Bounds | null {
  const boxes: Bounds[] = [];
  const ink = selection.size ? selectionBounds(strokes, selection) : null;
  if (ink) boxes.push(ink);
  for (const n of nodes) if (selectedNodes.has(n.id)) boxes.push(n);
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  };
}

/**
 * Calque d'encre du tableau blanc (#122) : les outils des carnets (stylo, surligneur, gomme par
 * tracé ou par zone, formes reconnues après un maintien, lasso) posés sur le canevas du
 * diagramme. Comme dans les carnets, seul le tracé en cours est dessiné, directement sur un
 * canevas 2D, sans rendu React : la latence du trait est la même.
 */
export function BoardInk({
  tool,
  color,
  size,
  eraser,
  shapes,
  strokes,
  nodes,
  selection,
  selectedNodes,
  onStrokes,
  onSelect,
  onMove,
  onStrokeTime,
}: BoardInkProps) {
  const t = useT();
  const flow = useReactFlow();
  const [tx, ty, zoom] = useStore((s) => s.transform);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<Gesture | null>(null);
  // Ce que le rendu montre d'un geste long (gomme, déplacement de la sélection).
  const [draft, setDraft] = useState<InkStroke[] | null>(null);
  const [shift, setShift] = useState<{ dx: number; dy: number } | null>(null);
  const view = useRef({ tx, ty, zoom });
  useEffect(() => {
    view.current = { tx, ty, zoom };
  }, [tx, ty, zoom]);

  // Canevas à la taille de la zone, en pixels réels de l'écran.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const fit = () => {
      const ratio = window.devicePixelRatio || 1;
      element.width = Math.round(element.clientWidth * ratio);
      element.height = Math.round(element.clientHeight * ratio);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const current = gesture;
    return () => {
      const g = current.current;
      if (g?.kind === 'stroke' && g.hold) clearTimeout(g.hold.timer);
    };
  }, []);

  /** Contexte prêt à dessiner en coordonnées du canevas, effacé. */
  const context = () => {
    const element = canvas.current!;
    const ctx = element.getContext('2d')!;
    const ratio = window.devicePixelRatio || 1;
    const { tx: x, ty: y, zoom: z } = view.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, element.width, element.height);
    ctx.setTransform(ratio * z, 0, 0, ratio * z, ratio * x, ratio * y);
    return ctx;
  };
  const clear = () => context();

  const drawLive = (stroke: InkStroke, complete = false) => {
    const ctx = context();
    // « Automatique » : la couleur du texte, lue sur le canevas (le 2D ne connaît pas currentColor).
    const fill = stroke.color === AUTO_COLOR ? getComputedStyle(canvas.current!).color : null;
    drawStroke(ctx, fill ? { ...stroke, color: fill } : stroke, complete);
  };

  const drawLasso = (points: Point[]) => {
    const ctx = context();
    ctx.save();
    ctx.setLineDash([8 / view.current.zoom, 6 / view.current.zoom]);
    ctx.lineWidth = 1.5 / view.current.zoom;
    ctx.strokeStyle = getComputedStyle(canvas.current!).getPropertyValue('--accent').trim();
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  };

  const toPoint = (e: PointerEvent): InkPoint => {
    const rect = canvas.current!.getBoundingClientRect();
    const { tx: x, ty: y, zoom: z } = view.current;
    return {
      x: (e.clientX - rect.left - x) / z,
      y: (e.clientY - rect.top - y) / z,
      p: e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5,
    };
  };

  const eraseAt = (base: InkStroke[], p: InkPoint) =>
    eraser === 'area'
      ? eraseArea(base, p, AREA_ERASER / view.current.zoom, uid)
      : base.filter((s) => !strokeHit(s, p, STROKE_ERASER / view.current.zoom));

  const bounds = unionBounds(strokes, selection, nodes, selectedNodes);

  const armHold = (g: Extract<Gesture, { kind: 'stroke' }>, at: InkPoint) => {
    if (g.hold) clearTimeout(g.hold.timer);
    g.hold = shapes
      ? {
          anchor: at,
          timer: window.setTimeout(() => {
            if (gesture.current !== g) return;
            const shape = recognizeShape(g.stroke.points);
            if (!shape) return;
            g.stroke = { ...g.stroke, points: shape.points };
            g.shaped = true;
            drawLive(g.stroke, true);
          }, HOLD_MS),
        }
      : undefined;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.button !== 5) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toPoint(e.nativeEvent);
    if (tool === 'eraser' || (e.buttons & PEN_ERASER_BUTTON) !== 0) {
      const draftStrokes = eraseAt(strokes, p);
      gesture.current = { kind: 'erase', pointerId: e.pointerId, draft: draftStrokes };
      setDraft(draftStrokes);
      return;
    }
    if (tool === 'lasso') {
      const b = bounds;
      if (b && p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height)
        gesture.current = { kind: 'move', pointerId: e.pointerId, from: p, dx: 0, dy: 0 };
      else gesture.current = { kind: 'lasso', pointerId: e.pointerId, points: [p] };
      return;
    }
    const highlighter = tool === 'highlighter';
    const g: Extract<Gesture, { kind: 'stroke' }> = {
      kind: 'stroke',
      pointerId: e.pointerId,
      stroke: {
        id: uid(),
        tool: highlighter ? 'highlighter' : 'pen',
        color,
        // Épaisseur choisie à l'écran : le tracé garde l'air voulu au zoom du moment.
        size: (highlighter ? size * 3 : size) / view.current.zoom,
        points: [p],
      },
    };
    gesture.current = g;
    armHold(g, p);
    drawLive(g.stroke);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    // Points intermédiaires du stylet (plus fluide qu'un point par image).
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    const points = (events.length ? events : [e.nativeEvent]).map(toPoint);
    const last = points[points.length - 1];
    switch (g.kind) {
      case 'erase':
        g.draft = points.reduce(eraseAt, g.draft);
        setDraft(g.draft);
        return;
      case 'lasso':
        g.points.push(...points);
        drawLasso(g.points);
        return;
      case 'move':
        g.dx = last.x - g.from.x;
        g.dy = last.y - g.from.y;
        setShift({ dx: g.dx, dy: g.dy });
        return;
      case 'stroke': {
        if (g.shaped) return;
        const list = g.stroke.points;
        for (const point of points) {
          const end = list[list.length - 1];
          if (Math.hypot(point.x - end.x, point.y - end.y) >= 0.5 / view.current.zoom)
            list.push(point);
        }
        // Seul le tracé en cours est redessiné.
        drawLive(g.stroke);
        onStrokeTime?.(e.timeStamp);
        const anchor = g.hold?.anchor;
        if (
          shapes &&
          (!anchor ||
            Math.hypot(last.x - anchor.x, last.y - anchor.y) * view.current.zoom > HOLD_TOLERANCE)
        )
          armHold(g, last);
      }
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gesture.current = null;
    clear();
    switch (g.kind) {
      case 'stroke':
        if (g.hold) clearTimeout(g.hold.timer);
        onStrokes([...strokes, { ...g.stroke, points: [...g.stroke.points] }]);
        break;
      case 'erase':
        if (g.draft.length !== strokes.length || g.draft.some((s, i) => s !== strokes[i]))
          onStrokes(g.draft);
        setDraft(null);
        break;
      case 'lasso': {
        const xs = g.points.map((p) => p.x);
        const ys = g.points.map((p) => p.y);
        const z = view.current.zoom;
        const tap =
          (Math.max(...xs) - Math.min(...xs)) * z < TAP &&
          (Math.max(...ys) - Math.min(...ys)) * z < TAP;
        if (tap) onSelect([], []);
        else onSelect(strokesInLasso(strokes, g.points), nodesInLasso(nodes, g.points));
        break;
      }
      case 'move':
        setShift(null);
        if (g.dx || g.dy) onMove(g.dx, g.dy);
        break;
    }
  };

  // Molette : le zoom du canevas continue de marcher pendant qu'un outil d'encre est actif.
  const onWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const { x, y, zoom: z } = flow.getViewport();
    if (e.ctrlKey || e.metaKey || !e.shiftKey) {
      const next = Math.min(4, Math.max(0.1, z * Math.exp(-e.deltaY * 0.002)));
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      void flow.setViewport({
        x: px - ((px - x) / z) * next,
        y: py - ((py - y) / z) * next,
        zoom: next,
      });
    } else void flow.setViewport({ x: x - e.deltaY, y, zoom: z });
  };

  const shown = draft ?? strokes;
  const moved = shift
    ? transformStrokes(shown, selection, { ...IDENTITY, dx: shift.dx, dy: shift.dy })
    : shown;
  const box =
    bounds && shift ? { ...bounds, x: bounds.x + shift.dx, y: bounds.y + shift.dy } : bounds;

  return (
    <>
      <ViewportPortal>
        <StrokeLayer strokes={moved} box={tool === 'lasso' || selection.size ? box : null} />
      </ViewportPortal>
      <canvas
        ref={canvas}
        className={`dg-ink-live tool-${tool}${tool === 'select' ? '' : ' active'}`}
        aria-label={tool === 'select' ? undefined : t(`diagram.board.tools.${tool}`)}
        aria-hidden={tool === 'select'}
        onPointerDown={tool === 'select' ? undefined : onPointerDown}
        onPointerMove={tool === 'select' ? undefined : onPointerMove}
        onPointerUp={tool === 'select' ? undefined : onPointerUp}
        onPointerCancel={tool === 'select' ? undefined : onPointerUp}
        onWheel={tool === 'select' ? undefined : onWheel}
      />
    </>
  );
}
